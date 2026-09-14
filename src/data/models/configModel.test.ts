/**
 * `resolveConfig`: which configuration wins, and what a broken one does.
 *
 * Batch 11 made the deployed bundle configurable without rebuilding it (ADR 0002), which
 * adds a second source for something the application has always read from exactly one. The
 * precedence and the two failure modes are the whole of the new behaviour, so they are the
 * whole of this file.
 *
 * The thing worth being careful about is the *fallback direction*. An operator's
 * hand-edited override that does not parse must not take the deployment down; it must fall
 * back to the configuration that was built in, which is known to work. Getting that
 * backwards would turn a typo in a JSON file into an empty schema tree with no databases.
 */
import { describe, expect, it, vi } from "vitest";

import { resolveConfig } from "./configModel";

const BUNDLED = {
  databases: [{ title: "Bundled", url: "http://localhost:3001" }],
  errorMsg: "bundled error",
};

const INJECTED = {
  databases: [{ title: "Injected", url: "https://postgrest.example.org" }],
  errorMsg: "injected error",
};

describe("resolveConfig", () => {
  it("uses the bundled configuration when nothing is injected", () => {
    expect(resolveConfig(BUNDLED, undefined).databases[0]?.title).toBe(
      "Bundled"
    );
    expect(resolveConfig(BUNDLED, null).databases[0]?.title).toBe("Bundled");
  });

  it("prefers an injected configuration over the bundled one", () => {
    const resolved = resolveConfig(BUNDLED, INJECTED);
    expect(resolved.databases[0]?.title).toBe("Injected");
    expect(resolved.databases[0]?.url).toBe("https://postgrest.example.org");
    expect(resolved.errorMsg).toBe("injected error");
  });

  it("falls back to the bundled configuration when the injected one is malformed", () => {
    const logged = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);

    // `databases` must be an array of objects with a title and a url.
    const resolved = resolveConfig(BUNDLED, { databases: "every one of them" });

    expect(resolved.databases[0]?.title).toBe("Bundled");
    expect(logged).toHaveBeenCalledOnce();
    expect(logged.mock.calls[0]?.[0]).toContain("__POSTGUI_CONFIG__");
    logged.mockRestore();
  });

  it("falls back to an empty configuration when both are malformed", () => {
    const logged = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);

    const resolved = resolveConfig({ databases: 7 }, { databases: 7 });

    expect(resolved.databases).toEqual([]);
    // Once for the override, once for the bundle: both are reported, because "the
    // deployment's override is broken" and "the build's own configuration is broken" are
    // different problems with different people to tell.
    expect(logged).toHaveBeenCalledTimes(2);
    logged.mockRestore();
  });

  it("keeps unknown keys, so a newer config.json does not lose fields", () => {
    const resolved = resolveConfig(BUNDLED, {
      ...INJECTED,
      somethingAddedLater: true,
    });
    expect(resolved["somethingAddedLater"]).toBe(true);
  });
});
