/**
 * A database and a PostgREST of our own, set up by following the README.
 *
 * The rest of this suite runs against `.claude/backend/`. That database is made with `scripts/`
 * too, but its PostgREST is configured by docker-compose.yml and its visitors may read. So it
 * says nothing about the README, whose `db.conf` let anybody change the data.
 *
 * Nothing is copied here. The files, their order, the statements for public reading and `db.conf`
 * are all read out of `scripts/` and README.md, and the only changes made to them are the ones
 * the README asks its reader for. If one of those is no longer there to be made, `fill` throws.
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Page } from "@playwright/test";

const DB_NAME = "my_database";
const AUTHENTICATOR_PASSWORD = "an-authenticator-password";
const JWT_SECRET = "a-secret-of-at-least-thirty-two-characters";

/** Marks this checkout's containers, so that a run cleans up after its own and no other. */
const LABEL = `postgui.shipped-setup=${process.cwd()}`;

/** Two tables with primary keys, which is all the README asks of somebody's data. */
const DATA = `
  CREATE TABLE actor (actor_id serial PRIMARY KEY, first_name text NOT NULL);
  CREATE TABLE film (film_id serial PRIMARY KEY, title text NOT NULL,
                     actor_id int REFERENCES actor);
  INSERT INTO actor (first_name) VALUES ('PENELOPE'), ('NICK'), ('ED');
  INSERT INTO film (title, actor_id) VALUES ('ACADEMY DINOSAUR', 1);
`;

/** The edit account in `scripts/Authentication.sql`, spelled as it is there. */
export const EDITOR = { email: "admin@domain.com", password: "CHNAGME123" };

export interface ShippedSetup {
  /** Where PostgREST answers. */
  url: string;
  /** Runs SQL as the database's owner and returns what it printed, one row to a line. */
  sql: (statements: string) => string;
}

function docker(args: string[], input = ""): string {
  return execFileSync("docker", args, {
    input,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  }).trim();
}

/** The one thing `pattern` captures in `text`; `what` is for the message when it is gone. */
function find(text: string, pattern: RegExp, what: string): string {
  const found = pattern.exec(text)?.[1];
  if (found === undefined) throw new Error(`Cannot find ${what}.`);
  return found;
}

function fill(text: string, values: Record<string, string>): string {
  return Object.entries(values).reduce((filled, [placeholder, value]) => {
    if (!filled.includes(placeholder)) {
      throw new Error(`There is no "${placeholder}" to replace any more.`);
    }
    // A function, because `$$` in a replacement string means one `$`, and SQL is full of it.
    return filled.replaceAll(placeholder, () => value);
  }, text);
}

const readme = (): string => readFileSync("README.md", "utf8");

/** The README's "Run the Scripts", from its heading to the next one. */
const scriptsSection = (): string =>
  find(
    readme(),
    /^#### Run the Scripts\n([\s\S]*?)^###/m,
    'the "Run the Scripts" section of README.md'
  );

/** The statements the README gives for letting visitors read without logging in. */
export const publicReadingSql = (): string =>
  find(scriptsSection(), /^```sql\n([\s\S]*?)^```/m, "its SQL block");

/** Every script the README lists, in its order, with its reader's changes made. */
function scripts(): string[] {
  const names = [...scriptsSection().matchAll(/^\d+\. `(.+?\.sql)`/gm)].map(
    (match) => match[1] ?? ""
  );
  const read = (name: string): string =>
    readFileSync(join("scripts", name), "utf8");

  return names.map((name) => {
    switch (name) {
      case "CREATE ROLE.sql":
        return fill(read(name), { "<<<<DATABASE_NAME>>>>": DB_NAME });
      case "Authentication.sql":
        return fill(read(name), {
          "fkajs;dlkfjieondskj82naj8jkldjkldas87": JWT_SECRET,
          CHANGE_THIS_PASSWORD: AUTHENTICATOR_PASSWORD,
          // The postgres image has no pgjwt, and neither has AWS RDS. The script names the
          // file to run instead.
          "CREATE EXTENSION IF NOT EXISTS pgjwt;": read(
            "pgjwt_alternative_for_aws_rds.sql"
          ),
        });
      default:
        return read(name);
    }
  });
}

function dbConf(): string {
  const block = find(
    readme(),
    /`db\.conf` file should contain the following:\n\s*```\n([\s\S]*?)^\s*```/m,
    "db.conf in README.md"
  );
  return fill(block, {
    DB_NAME,
    AUTHENTICATOR_PASSWORD,
    YOUR_SECRET: JWT_SECRET,
  });
}

/** The versions the rest of the suite runs against, so that there is one place to raise them. */
function image(name: string): string {
  return find(
    readFileSync(".claude/backend/docker-compose.yml", "utf8"),
    new RegExp(`^\\s*image: (${name}:\\S+)$`, "m"),
    `the ${name} image in docker-compose.yml`
  );
}

async function until(
  what: string,
  isReady: () => boolean | Promise<boolean>
): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    try {
      if (await isReady()) return;
    } catch {
      // Not yet. The deadline is what gives up.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`${what} was not ready after 60 seconds.`);
}

/** Removes what this checkout started, including after a start that failed half way. */
export function stopShippedSetup(): void {
  const ids = docker(["ps", "-aq", "--filter", `label=${LABEL}`]);
  if (ids !== "") docker(["rm", "--force", "--volumes", ...ids.split("\n")]);
}

/**
 * Points the production build at `databases`, the way a deployment does it. The first is
 * `/db/0`.
 */
export async function configure(
  page: Page,
  databases: { title: string; url: string }[]
): Promise<void> {
  const config = {
    databases: databases.map((database) => ({
      ...database,
      foreignKeySearch: true,
      primaryKeyFunction: true,
    })),
  };
  await page.route("**/postgui-config.js", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `window.__POSTGUI_CONFIG__ = ${JSON.stringify(config)};`,
    })
  );
}

/** `moreData` is for tables of the caller's own. The scripts run after it, as they should. */
export async function startShippedSetup(moreData = ""): Promise<ShippedSetup> {
  // Whatever an interrupted run of this checkout left behind.
  stopShippedSetup();

  const db = `postgui-shipped-setup-${randomUUID().slice(0, 8)}`;
  docker([
    ...["run", "--detach", "--name", db, "--label", LABEL],
    ...[
      "--env",
      "POSTGRES_PASSWORD=postgres",
      "--env",
      `POSTGRES_DB=${DB_NAME}`,
    ],
    // PostgREST's port: it shares this container's network, which is what makes the
    // `localhost:5432` in the README's db.conf true. Docker picks the port on this side.
    ...["--publish", "127.0.0.1::3001", image("postgres")],
  ]);
  const sql = (statements: string): string =>
    docker(
      [
        ...["exec", "--interactive", db, "psql", "--username=postgres"],
        ...[`--dbname=${DB_NAME}`, "--quiet", "--no-align", "--tuples-only"],
        "--set=ON_ERROR_STOP=1",
      ],
      statements
    );

  // Over TCP: while the image initialises, it answers on the socket and then restarts.
  await until("PostgreSQL", () => {
    docker(["exec", db, "pg_isready", "--host=127.0.0.1", "--quiet"]);
    return true;
  });
  for (const statements of [DATA, moreData, ...scripts()]) sql(statements);

  const api = `${db}-api`;
  docker([
    ...[
      "create",
      "--name",
      api,
      "--label",
      LABEL,
      "--network",
      `container:${db}`,
    ],
    ...[image("postgrest/postgrest"), "postgrest", "/db.conf"],
  ]);
  const directory = mkdtempSync(join(tmpdir(), "postgui-setup-"));
  try {
    writeFileSync(join(directory, "db.conf"), dbConf());
    docker(["cp", join(directory, "db.conf"), `${api}:/db.conf`]);
  } finally {
    rmSync(directory, { recursive: true });
  }
  docker(["start", api]);

  const url = `http://${docker(["port", db, "3001/tcp"])}`;
  await until("PostgREST", async () => (await fetch(url)).ok);
  return { url, sql };
}
