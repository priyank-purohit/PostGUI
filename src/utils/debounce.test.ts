/**
 * `debounce`, pinned against the three properties the two call sites depend on.
 *
 * The third is the one that matters: `HistoryPane` and `Navigation` both cancel on
 * unmount, and batch 10's defect 13 was a `lodash` debounce that was never cancelled --
 * a keystroke within 350 ms of unmount called `setState` on a dead component.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { debounce } from "./debounce";

describe("debounce", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("runs once, on the trailing edge, with the last call's arguments", () => {
    const calls: string[] = [];
    const d = debounce((value: string) => calls.push(value), 300);

    d("a");
    d("b");
    d("c");
    expect(calls).toEqual([]);

    vi.advanceTimersByTime(299);
    expect(calls).toEqual([]);

    vi.advanceTimersByTime(1);
    expect(calls).toEqual(["c"]);
  });

  it("restarts the window on every call rather than queueing a second run", () => {
    const calls: number[] = [];
    const d = debounce((n: number) => calls.push(n), 100);

    d(1);
    vi.advanceTimersByTime(90);
    d(2);
    vi.advanceTimersByTime(90);
    d(3);
    vi.advanceTimersByTime(90);
    expect(calls).toEqual([]);

    vi.advanceTimersByTime(10);
    expect(calls).toEqual([3]);
  });

  it("cancel() drops a pending run, and is safe when nothing is pending", () => {
    const calls: number[] = [];
    const d = debounce((n: number) => calls.push(n), 100);

    d(1);
    d.cancel();
    vi.advanceTimersByTime(1000);
    expect(calls).toEqual([]);

    // Idempotent: the unmount effect in both call sites can fire twice under StrictMode.
    d.cancel();
    d.cancel();
    expect(calls).toEqual([]);
  });

  it("is reusable after a run and after a cancel", () => {
    const calls: number[] = [];
    const d = debounce((n: number) => calls.push(n), 50);

    d(1);
    vi.advanceTimersByTime(50);
    d(2);
    vi.advanceTimersByTime(50);
    expect(calls).toEqual([1, 2]);

    d(3);
    d.cancel();
    d(4);
    vi.advanceTimersByTime(50);
    expect(calls).toEqual([1, 2, 4]);
  });
});
