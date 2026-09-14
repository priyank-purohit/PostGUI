import { login } from "../api/client";
import { failureOf } from "../api/errors";
import { describeFailure } from "../api/messages";
import * as lib from "../utils/library";

/**
 * What `App` gets back from `getUserDetails()`.
 *
 * `error` is new, and it is the whole point of bug 1. The old shape had no way to say
 * "the login attempt failed and here is why", so `App` could only look at `isLoggedIn`
 * and shrug.
 */
export interface UserDetails {
  isLoggedIn: boolean;
  jwtToken: Nullable<string>;
  name: string;
  /** `null` when nothing went wrong, or when nothing was attempted. */
  error: Nullable<string>;
}

const EMAIL_PATTERN =
  /^(([^<>()\]\\.,;:\s@"]+(\.[^<>()[\]\\.,;:\s@"]+)*)|(".+"))@((\[[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}])|(([a-zA-Z\-0-9]+\.)+[a-zA-Z]{2,}))$/; // From http://emailregex.com/

/**
 * Holds the credentials for one database and the JWT `/rpc/login` minted for them.
 *
 * ## Bug 1, and why it survived
 *
 * The old `_loginPostRequest` did this:
 *
 * ```js
 * let data = rawResp.data[0];
 * this._setStatusTokenExpiry(true, data.token, data.tokenExpiry);
 * ```
 *
 * and `_setStatusTokenExpiry` ended with:
 *
 * ```js
 * this.jwtTokenExpiry = expiry >= 0 ? expiry : Date.now() + 60 * 60 * 1000;
 * ```
 *
 * `scripts/Authentication.sql` declares `login()` as returning `basic_auth.jwt_token`,
 * which is a one-column composite: `(token text)`. **It has never returned
 * `tokenExpiry`.** So `data.tokenExpiry` was `undefined`, `undefined >= 0` is `false`,
 * and the client quietly awarded itself a one-hour session on the strength of a field
 * the server never sent. A login that should have been reported as unusable instead
 * looked completely successful for exactly sixty minutes.
 *
 * There was a second, newer break in the same three lines: `rawResp.data[0]` assumes the
 * PostgREST 5-8 habit of wrapping a composite return in a one-element array. PostgREST
 * 9+ returns the bare object, so on any current server `data[0]` is `undefined` and
 * `data.token` throws a `TypeError` -- caught, swallowed into `console.error`, and
 * reported to the user as nothing at all.
 *
 * Both are gone. `api/client.login()` validates the response against
 * `loginResponseSchema`, which requires `tokenExpiry` and accepts either PostgREST
 * shape, and every failure arrives here as a sentence that names what actually happened.
 */
export default class Auth {
  name: Nullable<string> = null;
  isLoggedIn = false;
  userEmail: Nullable<string> = null;
  userPassword: Nullable<string> = null;
  jwtToken: Nullable<string> = null;
  jwtTokenExpiry: Nullable<number> = null;
  /** The last thing that went wrong, as a sentence. Cleared by a successful login. */
  lastError: Nullable<string> = null;

  dbIndex: number;

  constructor(dbIndex: number) {
    this.dbIndex = dbIndex;
  }

  // Returns an object with info about the currently logged in user
  async getUserDetails(): Promise<UserDetails> {
    if (!this.isAuthenticated()) {
      await this.loginRequest();
    }
    return {
      isLoggedIn: this.isLoggedIn,
      jwtToken: this.jwtToken,
      name: this.name ?? this.userEmail ?? "Unknown",
      error: this.lastError,
    };
  }

  setCredentials(newEmail: string, newPassword: string): void {
    this.userEmail = newEmail;
    this.userPassword = newPassword;
    this.lastError = null;
  }

  // Get rid of the user credentials
  logout(): void {
    this.userEmail = null;
    this.userPassword = null;
    this.softLogout();
  }

  // Does not delete the email + pass
  softLogout(): void {
    this.name = null;
    this.isLoggedIn = false;
    this.jwtToken = null;
    this.jwtTokenExpiry = null;
    this.lastError = null;
  }

  // Return true iff user is authenticated and jwt is still valid
  isAuthenticated(): boolean {
    return (
      this.jwtTokenExpiry !== null &&
      this.jwtTokenExpiry > Date.now() &&
      this.userEmail !== null &&
      EMAIL_PATTERN.test(this.userEmail) &&
      this.userPassword !== null &&
      this.userPassword !== ""
    );
  }

  setDb(newDbIndex: number): void {
    this.softLogout();
    this.dbIndex = newDbIndex;
  }

  /**
   * Asks `/rpc/login` for a token.
   *
   * Silently does nothing when there are no credentials to send -- `App.componentDidMount`
   * calls this on every page load specifically to pick up an existing session, and
   * "you have not typed a password yet" is not an error worth a snackbar.
   */
  private async loginRequest(): Promise<void> {
    if (
      this.userEmail === null ||
      this.userEmail === "" ||
      this.userPassword === null ||
      this.userPassword === ""
    ) {
      return;
    }

    const baseUrl = lib.getDbConfig(this.dbIndex, "url");
    if (baseUrl === null) {
      this.fail("No URL is configured for this database in config.json.");
      return;
    }

    try {
      const session = await login(baseUrl, {
        email: this.userEmail,
        password: this.userPassword,
      });

      // A well-formed response can still be unusable. Saying so is the difference
      // between this and the old one-hour default.
      if (session.tokenExpiry <= Date.now()) {
        this.fail(
          `The database returned a session that had already expired (${new Date(
            session.tokenExpiry,
          ).toISOString()}). Check the server's clock and its login() function.`,
        );
        return;
      }

      this.isLoggedIn = true;
      this.jwtToken = session.token;
      this.jwtTokenExpiry = session.tokenExpiry;
      this.lastError = null;
    } catch (error) {
      const failure = failureOf(error);
      this.fail(
        failure === null
          ? `Login failed: ${error instanceof Error ? error.message : String(error)}`
          : describeFailure(failure, "login"),
      );
    }
  }

  private fail(message: string): void {
    this.isLoggedIn = false;
    this.jwtToken = null;
    this.jwtTokenExpiry = null;
    this.lastError = message;
  }

  toString(): string {
    return JSON.stringify({
      name: this.name,
      isLoggedIn: this.isLoggedIn,
      userEmail: this.userEmail,
      jwtTokenExpiry: this.jwtTokenExpiry,
      lastError: this.lastError,
    });
  }
}
