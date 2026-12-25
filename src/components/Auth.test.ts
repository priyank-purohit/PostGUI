/**
 * What `Auth` makes of the answers a database's `login()` can give.
 *
 * The one that matters most is `{ "token": "..." }` and nothing else, because that is what
 * `scripts/Authentication.sql` returns and so what an installation that followed the README
 * sends. 2.0.0 refused it, and no test noticed: the development database had a `login()` of
 * its own then, which added a `tokenExpiry`. Only this file covers an answer that has one now.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Auth from "./Auth";

const NOW = Date.parse("2026-12-24T12:00:00Z");
const MINUTE = 60 * 1000;
const originalFetch = globalThis.fetch;

/** Logs in against a database that answers `/rpc/login` with `body`. */
async function logIn(body: unknown): Promise<{ auth: Auth; asked: string[] }> {
  const asked: string[] = [];
  globalThis.fetch = (input) => {
    asked.push(input instanceof Request ? input.url : String(input));
    return Promise.resolve(new Response(JSON.stringify(body)));
  };
  const auth = new Auth(0);
  auth.setCredentials("admin@domain.com", "secret");
  await auth.getUserDetails();
  return { auth, asked };
}

beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(NOW);
});

afterEach(() => {
  vi.restoreAllMocks();
  globalThis.fetch = originalFetch;
});

describe("a login() that does not say when its token expires", () => {
  it.each([
    ["the object PostgREST 8 and later send", { token: "a.b.c" }],
    ["the list older versions send", [{ token: "a.b.c" }]],
    ["an expiry of null", { token: "a.b.c", tokenExpiry: null }],
  ])("logs in: %s", async (_name, body) => {
    const { auth } = await logIn(body);

    expect(auth.lastError).toBeNull();
    expect(auth.isLoggedIn).toBe(true);
    expect(auth.jwtToken).toBe("a.b.c");
  });

  it("is taken to last an hour, and then asked again", async () => {
    const { auth, asked } = await logIn({ token: "a.b.c" });
    expect(asked).toHaveLength(1);

    vi.mocked(Date.now).mockReturnValue(NOW + 59 * MINUTE);
    await auth.getUserDetails();
    expect(asked).toHaveLength(1);

    vi.mocked(Date.now).mockReturnValue(NOW + 61 * MINUTE);
    await auth.getUserDetails();
    expect(asked).toHaveLength(2);
  });
});

describe("a login() that does say", () => {
  it("is believed", async () => {
    const tokenExpiry = NOW + 5 * MINUTE;
    const { auth } = await logIn({ token: "a.b.c", tokenExpiry });

    expect(auth.isLoggedIn).toBe(true);
    expect(auth.jwtTokenExpiry).toBe(tokenExpiry);
  });

  it("is refused when the session is already over", async () => {
    const { auth } = await logIn({ token: "a.b.c", tokenExpiry: NOW - 1 });

    expect(auth.isLoggedIn).toBe(false);
    expect(auth.jwtToken).toBeNull();
    expect(auth.lastError).toMatch(/already expired/);
  });

  it("is refused when the expiry is not a time", async () => {
    const { auth } = await logIn({ token: "a.b.c", tokenExpiry: "soon" });

    expect(auth.isLoggedIn).toBe(false);
    expect(auth.lastError).toMatch(/tokenExpiry/);
  });
});

it("is refused without a token", async () => {
  const { auth } = await logIn({ tokenExpiry: NOW + MINUTE });

  expect(auth.isLoggedIn).toBe(false);
  expect(auth.lastError).toMatch(/token/);
});
