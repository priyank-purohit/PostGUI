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
 * How long a session is taken to last when `login()` does not say: the hour that the one in
 * `scripts/Authentication.sql` gives its tokens.
 */
const ASSUMED_SESSION_MS = 60 * 60 * 1000;

/**
 * Holds the credentials for one database and the JWT `/rpc/login` minted for them.
 *
 * The `login()` in `scripts/Authentication.sql` returns a token and nothing else, so a
 * missing `tokenExpiry` is the ordinary case and not a fault. Batch 3 took it for one, and
 * 2.0.0 refused every login on a database that had been set up with that script. No test
 * noticed, because the development database (`.claude/backend/sql/50-auth.sql`) does send a
 * `tokenExpiry`; `Auth.test.ts` and `e2e/login.spec.ts` cover the answer without one now.
 *
 * Every failure arrives here as a sentence that names what happened. In version 1 the answer
 * was read as `rawResp.data[0]`, which is `undefined` on PostgREST 8 and later, and the
 * error that caused went to the console and nowhere else.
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

      const expiry = session.tokenExpiry ?? Date.now() + ASSUMED_SESSION_MS;

      // A well-formed response can still be unusable.
      if (expiry <= Date.now()) {
        this.fail(
          `The database returned a session that had already expired (${new Date(
            expiry
          ).toISOString()}). Check the server's clock and its login() function.`
        );
        return;
      }

      this.isLoggedIn = true;
      this.jwtToken = session.token;
      this.jwtTokenExpiry = expiry;
      this.lastError = null;
    } catch (error) {
      const failure = failureOf(error);
      this.fail(
        failure === null
          ? `Login failed: ${error instanceof Error ? error.message : String(error)}`
          : describeFailure(failure, "login")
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
