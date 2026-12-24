/**
 * The search field in the app bar: what colour its text is, and what empties it.
 *
 * The field sits on an indigo bar until its hint opens, and on white while the hint is open.
 * It also shares its term with the schema tree, whose "Searching: ..." chip can clear it.
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import Navigation from "./Navigation";

const noop = () => undefined;

/** `Screen`, as far as the search is concerned: it owns the term, and others can clear it. */
function Owner(): React.ReactElement {
  const [searchTerm, setSearchTerm] = useState("");
  const [dbIndex, setDbIndex] = useState(0);
  return (
    <>
      <Navigation
        dbIndex={dbIndex}
        table="actor"
        isLoggedIn={false}
        leftPaneVisibility={true}
        publicDBStatus="read"
        searchTerm={searchTerm}
        changeSearchTerm={setSearchTerm}
        toggleLeftPane={noop}
        toggleHistoryPane={noop}
        setUserEmailPassword={noop}
        handleLogoutClick={noop}
      />
      <button
        type="button"
        onClick={() => {
          setSearchTerm("");
        }}
      >
        clear
      </button>
      <button
        type="button"
        onClick={() => {
          setDbIndex(1);
        }}
      >
        switch database
      </button>
      <output>{searchTerm}</output>
    </>
  );
}

function field(): HTMLInputElement {
  const input = screen.getByPlaceholderText("Search");
  if (!(input instanceof HTMLInputElement)) {
    throw new Error("The search field is not an input any more.");
  }
  return input;
}

function type(value: string): void {
  fireEvent.change(field(), { target: { value } });
}

function wait(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

function term(): string {
  return screen.getByRole("status").textContent;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

it("draws dark text while the hint has the field on white, and the bar's own colour otherwise", () => {
  render(<Owner />);
  const root = field().closest(".MuiInputBase-root");
  const box = field().closest(".MuiTextField-root");
  if (root === null || box === null) {
    throw new Error("The search field is not a TextField any more.");
  }
  // The AppBar's contrast text, inherited.
  expect(getComputedStyle(root).color).toBe("rgb(255, 255, 255)");

  type("act");
  wait(400);

  expect(getComputedStyle(box).backgroundColor).toBe("rgb(255, 255, 255)");
  expect(getComputedStyle(root).color).toBe("rgba(0, 0, 0, 0.87)");

  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(getComputedStyle(root).color).toBe("rgb(255, 255, 255)");
});

it("empties when the search is cleared somewhere else", () => {
  render(<Owner />);
  type("actor");
  wait(400);
  expect(term()).toBe("actor");
  expect(field().value).toBe("actor");

  fireEvent.click(screen.getByRole("button", { name: "clear" }));

  expect(field().value).toBe("");
  expect(term()).toBe("");
});

it("does not bring the old search back from a keystroke that was still waiting", () => {
  render(<Owner />);
  type("act");
  wait(400);
  type("actor");
  wait(100);

  fireEvent.click(screen.getByRole("button", { name: "clear" }));
  wait(1000);

  expect(term()).toBe("");
  expect(field().value).toBe("");
});

it("empties when the database changes before the first search has run", () => {
  render(<Owner />);
  type("actor");
  wait(100);

  fireEvent.click(screen.getByRole("button", { name: "switch database" }));
  wait(1000);

  expect(term()).toBe("");
  expect(field().value).toBe("");
});

it("keeps what is typed while an earlier search arrives", () => {
  render(<Owner />);
  type("act");
  wait(400);
  type("acto");
  expect(field().value).toBe("acto");
  wait(400);

  expect(term()).toBe("acto");
  expect(field().value).toBe("acto");
});
