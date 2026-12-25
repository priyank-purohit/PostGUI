/**
 * What a feature-discovery overlay does, pinned.
 *
 * Batch 16 wrote these against `FeatureDiscoveryPrompt` and `Circles` while both were
 * still classes, and then converted the pair without editing this file. So a reading here
 * is what the 2019 component does, including two things that look like mistakes: a prompt
 * mounted already open stays closed, and a mousedown anywhere outside asks to close it
 * whether or not it is open.
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import type React from "react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import FeatureDiscoveryPrompt from "./FeatureDiscoveryPrompt";

function Prompt(props: {
  open: boolean;
  onClose?: () => void;
}): React.ReactElement {
  return (
    <FeatureDiscoveryPrompt
      open={props.open}
      onClose={props.onClose ?? (() => undefined)}
      title="A title"
      description="A description"
      backgroundColor="grey"
      opacity={0.95}
    >
      <button type="button">anchor</button>
    </FeatureDiscoveryPrompt>
  );
}

/** The portal containers this component appends to `document.body`. */
function portals(): HTMLElement[] {
  return Array.from(document.body.children).filter(
    (node): node is HTMLElement =>
      node instanceof HTMLElement && node.style.position === "fixed"
  );
}

afterEach(() => {
  vi.useRealTimers();
});

describe("the portal", () => {
  it("appends one container per prompt, even under StrictMode, and removes it on unmount", () => {
    const { unmount } = render(
      <StrictMode>
        <Prompt open={false} />
        <Prompt open={false} />
      </StrictMode>
    );
    expect(portals()).toHaveLength(2);
    unmount();
    expect(portals()).toHaveLength(0);
  });

  it("injects the two keyframes once, however many prompts mount", () => {
    const before = document.head.querySelectorAll("style").length;
    const first = render(<Prompt open={false} />);
    const second = render(<Prompt open={false} />);
    const after = document.head.querySelectorAll("style").length;
    // Zero or two, depending on whether an earlier test in this file mounted one already.
    expect([0, 2]).toContain(after - before);
    first.unmount();
    second.unmount();
  });
});

describe("opening and closing", () => {
  it("is closed, aria-hidden and unnamed while `open` is false", () => {
    render(<Prompt open={false} />);
    expect(screen.queryByRole("dialog")).toBeNull();
    const title = screen.getByText("A title");
    expect(title.closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it("does NOT open when it is mounted with `open` already true", () => {
    render(<Prompt open={true} />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      screen.getByText("A title").closest('[aria-hidden="true"]')
    ).not.toBeNull();
  });

  it("opens on the false -> true transition, as a named dialog", () => {
    const { rerender } = render(<Prompt open={false} />);
    rerender(<Prompt open={true} />);

    const dialog = screen.getByRole("dialog", { name: "A title" });
    expect(dialog.getAttribute("aria-hidden")).toBeNull();
    expect(dialog.getAttribute("tabindex")).toBe("-1");
    const describedBy = dialog.getAttribute("aria-describedby") ?? "";
    expect(document.getElementById(describedBy)?.textContent).toBe(
      "A description"
    );
    // The anchor is raised above the portal while open.
    expect(screen.getByText("anchor").style.zIndex).toBe("2");
    expect(screen.getByText("anchor").style.position).toBe("relative");
  });

  /**
   * Pinned as it is, not as the comments say it is. `open()` calls `node.focus()` in the
   * same commit that *asks* for `tabIndex={-1}`, so the node is not focusable yet and the
   * call does nothing. Making it "work" would pull focus out of the app bar's search
   * field 350 ms into typing, because that field is what opens its own prompt.
   */
  it("does not move focus when it opens, and gives focus back to where it was when it closes", () => {
    function Harness(props: { open: boolean }): React.ReactElement {
      return (
        <>
          <input data-testid="elsewhere" />
          <input data-testid="later" />
          <Prompt open={props.open} />
        </>
      );
    }
    const { rerender } = render(<Harness open={false} />);
    const elsewhere = screen.getByTestId("elsewhere");
    elsewhere.focus();

    rerender(<Harness open={true} />);
    expect(screen.getByRole("dialog", { name: "A title" })).toBeDefined();
    expect(document.activeElement).toBe(elsewhere);

    // The user moves on while it is open; closing takes focus back to where it was at
    // the moment of opening.
    screen.getByTestId("later").focus();
    rerender(<Harness open={false} />);
    expect(document.activeElement).toBe(elsewhere);
  });

  it("opens, closes and opens again under StrictMode", () => {
    const at = (open: boolean): React.ReactElement => (
      <StrictMode>
        <Prompt open={open} />
      </StrictMode>
    );
    const { rerender } = render(at(false));
    for (const open of [true, false, true]) {
      rerender(at(open));
      expect(screen.queryAllByRole("dialog")).toHaveLength(open ? 1 : 0);
    }
  });

  it("closes on the true -> false transition", () => {
    const { rerender } = render(<Prompt open={false} />);
    rerender(<Prompt open={true} />);
    rerender(<Prompt open={false} />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("anchor").style.zIndex).toBe("1");
  });
});

describe("dismissal", () => {
  it("Escape asks to close only while open", () => {
    const calls: string[] = [];
    const onClose = (): void => {
      calls.push("close");
    };
    const { rerender } = render(<Prompt open={false} onClose={onClose} />);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(calls).toHaveLength(0);

    rerender(<Prompt open={true} onClose={onClose} />);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(calls).toHaveLength(1);
  });

  it("a mousedown outside asks to close WHETHER OR NOT it is open", () => {
    const calls: string[] = [];
    const onClose = (): void => {
      calls.push("close");
    };
    render(<Prompt open={false} onClose={onClose} />);
    fireEvent.mouseDown(document.body);
    expect(calls).toHaveLength(1);
    // Inside the prompt's own root: not a click outside.
    fireEvent.mouseDown(screen.getByText("A title"));
    expect(calls).toHaveLength(1);
  });
});

describe("a caller whose handler changes", () => {
  it("calls the newest onClose, from Escape and from a mousedown outside", () => {
    const calls: string[] = [];
    const { rerender } = render(
      <Prompt open={false} onClose={() => calls.push("first")} />
    );
    rerender(<Prompt open={true} onClose={() => calls.push("second")} />);

    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.mouseDown(document.body);
    expect(calls).toEqual(["second", "second"]);
  });
});

describe("following the anchor", () => {
  /**
   * Two things about the caption's geometry that a conversion can silently change.
   *
   * The outer circle is `min(window.innerWidth, 900)` wide, read at render time -- so a
   * resize has to reach a render. And whether the caption sits above or below the centre
   * is decided by `onResize` from the position the component had *before* the measurement
   * it is in the middle of taking, so it lags the anchor by one measurement.
   */
  it("sizes the circle from the window and places the caption from the previous position", () => {
    const rect = { top: 10 };
    const measure = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(() => new DOMRect(40, rect.top, 30, 30));
    const innerWidth = window.innerWidth;
    try {
      const { rerender } = render(<Prompt open={false} />);
      // The anchor has moved far down the page by the time the prompt opens.
      rect.top = 700;
      rerender(<Prompt open={true} />);

      const dialog = screen.getByRole("dialog");
      const outer = dialog.firstElementChild?.firstElementChild;
      const textBox = outer?.firstElementChild;
      if (
        !(outer instanceof HTMLElement) ||
        !(textBox instanceof HTMLElement)
      ) {
        throw new Error("no circle");
      }
      const size = Math.min(window.innerWidth, 900);
      expect(outer.style.width).toBe(`${String(size)}px`);
      // Below the centre: decided from top=10, the position at mount.
      expect(textBox.style.marginTop).toBe(`${String(size / 2 + 35 + 20)}px`);

      // The next resize decides from top=700, and narrows the circle.
      window.innerWidth = 500;
      fireEvent(window, new Event("resize"));
      expect(outer.style.width).toBe("500px");
      expect(textBox.style.marginTop).toBe(`${String(250 - 35 - 100 - 20)}px`);
    } finally {
      measure.mockRestore();
      window.innerWidth = innerWidth;
    }
  });

  it("polls the anchor's position every 50 ms while open, and stops on unmount", () => {
    vi.useFakeTimers();
    const { rerender, unmount } = render(<Prompt open={false} />);
    const anchor = screen.getByText("anchor");
    let top = 100;
    anchor.getBoundingClientRect = () => new DOMRect(40, top, 30, 30);

    rerender(<Prompt open={true} />);
    const dialog = screen.getByRole("dialog");
    const circles = dialog.firstElementChild;
    if (!(circles instanceof HTMLElement)) {
      throw new Error("no circles");
    }
    expect(circles.style.top).toBe("80px");
    expect(circles.style.left).toBe("20px");

    top = 300;
    act(() => {
      vi.advanceTimersByTime(60);
    });
    expect(circles.style.top).toBe("280px");

    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
