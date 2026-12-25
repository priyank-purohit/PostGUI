# PostGUI

**A React web application to query and share any PostgreSQL database.**

## Version 2

Version 2.0.0 is PostGUI rebuilt on current tools: React 19, TypeScript throughout, Material UI 9 and Vite. It does the same job as version 1 and looks much the same. What is new for users:

- Every table and query has its own address, so you can bookmark it, share it, and use Back and Forward.
- Tables with array columns open properly, and array columns can be filtered.
- A Docker image, configured when it starts rather than when it is built.

**Coming from version 1?** Read [Upgrading from version 1](#upgrading) first. Some changes can break an existing installation.


## Table of Contents
1. [ Introduction ](#introduction)
1. [ Features ](#features)
1. [ Use Case Scenarios ](#usecases)
1. [ Upgrading from version 1 ](#upgrading)
1. [ Installation ](#installation)
1. [ Configuration File ](#configuration)
1. [ Deployment ](#deployment)
1. [ Security and Deployment Checklist ](#checklist)
1. [ Contact ](#contact)



<a name="introduction"></a>
## Introduction

PostGUI is a React web application that serves as a front-end to any PostgreSQL database using the PostgREST automatic API tool. PostGUI can automatically adapt any PostgreSQL database to provide an overview of the schema, a visual query builder to execute a SQL query, and a login system to control access to the data. The entire framework can run on a personal computer, or on a web server (for data sharing over the internet).

This is a Masters project intended to be a web-based framework for data sharing and making data more accessible to non-computer programmers. Originally intended for biology community, the generic approach towards data has made this framework into a simple alternative to creating a new custom web application each time data set(s) need to be shared. These web applications are usually non-adaptive and require significant changes if the data source changes.

A PostgreSQL database is a pre-requisite to setting up this framework - specific tips on database schema design are provided in the Installation section. Configuration of PostgREST and PostGUI can be done in a matter of minutes. The PostGUI configuration file (at `/src/data/config.json`) in this repository demonstrates how to customize the front-end for a [sample PostgreSQL database](https://neon.com/postgresql/getting-started/sample-database). PostgREST configuration is provided, along with some suggestions on PostgreSQL database schema design for optimal experience.


<p align="center">
  <img src="/docs/images/full-ui.png" width="900">
</p>


To get help with confirming use cases/feasibility or anything else, please make a new issue on this GitHub repository. This data sharing framework relies on popular open-source works such as: [Material UI](https://mui.com/material-ui/), [PostgREST](https://docs.postgrest.org/en/stable/), [React Query Builder](https://react-querybuilder.js.org/), etc.


<a name="features"></a>
## Features

#### Data Compatibility

PostGUI is designed to be database agnostic by automatically adapting to the client's database schema. This framework can be setup to query and share a biology, finance, or a sports statistics PostgreSQL database. In short, any tabular data set can be accessed and shared using this framework. If the data set(s) in question can be represented as tables, then the data set(s) is compatible with this framework. Complex data types such as images, videos, or sound clips are currently untested and unsupported.

The client must organize the data to be shared in a PostgreSQL database running on a local computer (only data access, no data sharing over the internet) or a web  server (data access, and data sharing over the internet). Certain features of PostGUI require specific database schema design. For example, to allow users to edit the database tables, the database tables must have a defined primary key (PK) attribute. However, if a PK is not defined for a table, PostGUI will gracefully disable the edit feature for the table.


#### Database Picker

<p align="center">
  <img src="/docs/images/db-picker.png" width="350">
</p>

The database picker allows multiple PostgreSQL databases to be shared from a single instance of PostGUI. The database name is customizable using the `/src/data/config.json` file.

#### Database Schema

<p align="center">
  <img src="/docs/images/schema.png" width="350">
</p>

The database schema (tables, columns, and foreign keys) is shown in the left panel of the PostGUI user interface (UI). The tables and columns can be renamed for a more user-friendly table and column name. Foreign Keys also are shown with “Referenced by” and “FK to” labels.

#### Search Feature

<p align="center">
  <img src="/docs/images/search.png" width="700">
</p>

Search feature can be used to find a table or column quickly. To search for a specific table vs. a column, each search term can be tagged with ‘[table]’ or ‘[column]’.

#### Query Builder and Query Options

<p align="center">
  <img src="/docs/images/query.png" width="700">
</p>

The visual query builder ([react-querybuilder](https://react-querybuilder.js.org/), with the Material UI adapter) makes the application usable by anyone unfamiliar with SQL: pick a column, pick an operator, type a value, and nest AND/OR groups as deeply as the question needs. Operators are chosen per column from the database's own schema — comparisons and `in` for numbers, `contains`/`in` for text, and PostgreSQL's containment, contained-by and overlap operators for array columns. Query options fine-tune what comes back, and the exact row count feature confirms the full result is being shown. Without it the total is an estimate, marked with a `~`.

Running a query puts it in the page address, so it can be shared as a link. The history pane lists the queries you have run.

#### Data Table

<p align="center">
  <img src="/docs/images/table.png" width="700">
</p>

The query result component features a high-performance data table ([MUI X Data Grid](https://mui.com/x/react-data-grid/), MIT tier) that can sort and resize columns, page through results, edit individual cell values and mark rows for deletion (if the edit feature is enabled).

#### Download Data

<p align="center">
  <img src="/docs/images/downloads.png" width="400">
</p>

The Downloads card features options to download the currently loaded data in CSV, JSON, and XML formats. In addition, it allows for column values to be copied as comma-separated values – this may be used in lieu of a join-table VIEW.

#### Authentication System

<p align="center">
  <img src="/docs/images/auth.png" width="450">
</p>

Basic authentication system gets you started with the “database-first” approach to secure authentication system. Three basic users are available by simply executing the Authentication SQL script – read, edit, and admin. The Installation section provides further instructions on how to set up the authentication system. Further comments in the Security Checklist section.

#### Edit Contents

<p align="center">
  <img src="/docs/images/edit.png" width="400">
</p>

Edit Content feature allows authenticated users to change the table contents if a primary key is defined for the table. A record of database changes is also kept in a separate table.

A row is found by its primary key. If the database answers that it changed no row, because the row was removed meanwhile or a policy or trigger left it alone, PostGUI says so and records nothing. A row whose key is a number too long for a browser to hold exactly (a `bigint` above 9007199254740991, or a number of more than 15 digits) is shown but cannot be edited or deleted, and the edit card says why.



<a name="usecases"></a>
## Use Case Scenarios

This project was built to solve three main scenarios:

#### Accessing a database (no data sharing)

Set up the PostgreSQL database, PostgREST API tool, and the PostGUI web application on a local computer for database access without any data sharing over the internet.

#### Sharing a database (read-only data sharing mode)

Set up the PostgreSQL database, PostgREST API tool, and the PostGUI web application on a web server for data sharing over the internet.

#### Sharing a database with edit access (read and write access for authenticated users)

Set up the PostgreSQL database, PostgREST API tool, and the PostGUI web application on a web server. In addition, enable the edit feature by ensuring each table has a primary key defined, presence of the primary_keys function in the PostgreSQL database, and enabling the feature in the configuration file of PostGUI.



<a name="upgrading"></a>
## Upgrading from version 1

### Breaking changes

**Configuration file.** The file is now checked when the application starts.

- **One value of the wrong type rejects the whole file.** For a file built into the application, no databases are listed; for one given to the Docker image, the built-in configuration is used instead. Either way the reason is in the browser's console. The likeliest cause is `values`, which must be a list of text: write `["1", "2"]`, not `[1, 2]` or `{"a": "A"}`.
- **Operators have new names.** A column's `operators` list silently loses any name that is not in the right-hand column:

  | Version 1 | Version 2 |
  | --- | --- |
  | `equal` | `=` |
  | `not_equal` | `!=` |
  | `greater` | `>` |
  | `less` | `<` |
  | `greater_or_equal` | `>=` |
  | `less_or_equal` | `<=` |
  | `is_null` | `null` |
  | `is_not_null` | `notNull` |
  | `regex` | `matchesRegex` |
  | `in`, `contains` | unchanged |

- **A column's `validation` rules are ignored.** Use constraints in the database instead.

**Building and hosting.**

- Node.js 24.15 or later in the 24 series, or 26 and later. Packages are installed with pnpm, not npm.
- `npm start` is now `pnpm dev`. `build-and-serve`, `windows-start` and `eject` are gone.
- `pnpm build` writes to `dist/`, not `build/`.
- The web server must answer unknown paths with `index.html`. Tables have their own addresses now, and without this, refreshing one gives a 404. See [Any other static host](#static-host).
- The oldest supported browsers are Chrome 117, Edge 121, Firefox 121 and Safari 17.

**Database.**

- PostGUI is tested against PostgREST 16.3 and PostgreSQL 18. Older versions may work, but have not been tried.
- `primary_keys()` has been rewritten. The old one could return nothing to the role PostgREST uses, which silently turned off row editing.

**For users.**

- A table can be sorted by one column at a time, not several.
- The history keeps the latest 200 queries.

Links shared from version 1 still work, and the saved query history is carried over.

### Upgrade steps

1. Keep a copy of your `config.json`, and change it as described above.
1. Check which roles may write to your tables. The next step can make row editing available where it was not.
1. Run `/scripts/CREATE FUNCTION.sql` on your database again. It only replaces the two functions.
   **Do not run `CREATE TABLE change_log.sql` again: it deletes the existing change log.**
1. Upgrade PostgREST if yours is older. Its own release notes list what changes in its configuration.
1. Look at `db-anon-role` in PostgREST's `db.conf`. If it is your own database user, [change it](#anon-role): anyone who can reach PostgREST can change your data.
1. Install Node.js and [pnpm](https://pnpm.io/installation), delete `node_modules` and `package-lock.json`, then run `pnpm install` and `pnpm build`. Or build the [Docker image](#docker-image), which needs neither.
1. Point your web server at `dist/`, and make it answer unknown paths with `index.html`.
1. Open the application and check that your databases are listed. Then open a table, refresh the page, and check the operators of any column you customized.



<a name="installation"></a>
## Installation

### Pre-requisite

This installation guide will walk you through setting up a production-like version of the framework with all features enabled on your personal computer. After testing on your personal computer, deploying the three components of the framework on a web server will allow you to share the data over the internet.


### Get Software
1. Install [Node.js](https://nodejs.org/en/), 24.15 or later in the 24 series, or 26 and later, and [pnpm](https://pnpm.io/installation).
1. Install [PostgreSQL](https://www.postgresql.org/download/).
1. Download [PostgREST 16.3](https://github.com/PostgREST/postgrest/releases/tag/v16.3), the version PostGUI is tested against.

### PostgreSQL Setup

#### Get Started with a Sample Database

With [Docker](https://www.docker.com/) installed, one command starts PostgreSQL and PostgREST with a DVD rental sample database, already set up for logging in and editing:

```bash
.claude/scripts/backend.sh up       # PostgREST on http://127.0.0.1:3001
.claude/scripts/backend.sh creds    # the logins it created
```

It is for trying PostGUI out on your own computer, and its passwords are public. If you use it, skip to [PostGUI Setup](#postgui-setup).

To load a sample into your own PostgreSQL instead, follow the instructions for the [DVD Rental sample database](https://neon.com/postgresql/getting-started/sample-database).


#### Get Started with Your Data

This framework is compatible with any data set(s) that can be represented as a data table. The data set(s) is required to be inserted into the PostgreSQL database system to ensure data integrity and consistent data access. Having a well designed PostgreSQL database is important because PostGUI does not enforce any hard requirements on the database schema design. However, to take full advantage of all PostGUI features, do consider the following when designing your PostgreSQL database schema:

1. Ensure necessary column and table attributes are present:
   1. Foreign Key: required only to show two-way relationships in the left panel in addition to the `foreign_keys` function from the `/scripts/` directory.
   1. Primary Key: required only to enable the Edit Feature in addition to the `primary_keys` function from the `/scripts` directory.
   1. NOT NULL, CHECK, and data types should be carefully considered because they serve as back-end sanitation of input coming from the Edit Feature.
1. Create necessary VIEWs: To prevent Denial of Service attacks, the PostgREST framework does not allow for arbitrary table joins. Therefore, the client must predefine join tables when queries spanning multiple tables will be executed frequently. 
1. Create necessary indexes: important feature of large tables in order to speed up the query response time. When the CONTAINS operator will be used frequently with a string column, a `pg_trgm` index would be important to improve performance.

#### Run the Scripts

These are in the `/scripts/` directory. Run them in this order:

1. `CREATE FUNCTION.sql`: the functions that list foreign and primary keys.
1. `CREATE ROLE.sql`: the read and edit roles. Replace the database name placeholders first.
1. `CREATE TABLE change_log.sql`: the record of edits. **It deletes any change log that is already there.**
1. `Authentication.sql`: the login system, and the roles PostgREST uses. Change the secret, emails and passwords in it first.

Visitors who have not logged in cannot read anything yet. To let them read your tables, run this too, and again whenever you add a table:

```sql
GRANT SELECT ON ALL TABLES IN SCHEMA public TO anon;
-- The change log holds the email addresses of the people who made the edits.
REVOKE ALL ON TABLE change_log FROM anon;
```


### PostgREST Setup:
1. Download and extract the PostgREST binary file into a folder from: https://github.com/PostgREST/postgrest/releases/tag/v16.3.
1. Create a configuration file named `db.conf` in the same folder as the PostgREST binary.
1. `db.conf` file should contain the following:
      ```
           db-uri = "postgres://authenticator:AUTHENTICATOR_PASSWORD@localhost:5432/DB_NAME"
           db-schemas = "public"
           db-anon-role = "anon"
           db-pool = 10
           server-host = "*4"
           server-port = 3001
           # The same secret as in Authentication.sql, 32 characters or more
           jwt-secret = "YOUR_SECRET"
      ```
   1. This configuration file can be further customized as described in the original docs: https://docs.postgrest.org/en/stable/references/configuration.html.
1. Be sure to replace AUTHENTICATOR_PASSWORD, DB_NAME and YOUR_SECRET in the above configuration file. Leave `authenticator` and `anon` as they are: `Authentication.sql` created them.
1. Using a command line tool, navigate to the folder containing the PostgREST binary and config file.
1. Run the PostgREST tool: `./postgrest ./db.conf` (`postgrest.exe` on Windows).
1. Open http://localhost:3001 in a browser. You should see a description of your database, in JSON.

<a name="anon-role"></a>
#### If `db-anon-role` Is Your Own Database User

Earlier versions of this guide said to set it up that way. **It lets anyone who can reach PostgREST change your data without logging in.** It can also make PostGUI refuse a correct password, with the message "permission denied for schema basic_auth". To fix it:

1. Choose a password, and run this on your database:

   ```sql
   ALTER ROLE authenticator LOGIN PASSWORD 'CHANGE_THIS_PASSWORD';
   GRANT readuser, edituser TO authenticator;
   -- An earlier version of the script let visitors read this table of password hashes.
   REVOKE ALL ON TABLE pg_authid FROM anon;
   ```
1. Change `db-uri` and `db-anon-role` in `db.conf` to the ones above, and restart PostgREST.
1. Visitors who have not logged in can no longer read your tables. If they should, run the statements at the end of [Run the Scripts](#run-the-scripts).

<a name="postgui-setup"></a>
### PostGUI Setup:
1. Open a new command line terminal.
1. Clone this repository: `git clone git@github.com:priyank-purohit/PostGUI.git`
1. Navigate into the cloned repository: `cd PostGUI`.
1. Install node dependencies by executing: `pnpm install`.
1. Create a basic configuration file for the front-end web application:
   1. Configuration file location: `/src/data/config.json`.
   1. Change the `url` if any changes were made to the PostgREST port, or if the PostgREST instance is running on a web server.
   1. Give an appropriate title to the database.
1. Using the command line tool, execute `pnpm dev` to run the web application at http://127.0.0.1:8771 (`pnpm build` produces a deployable `dist/` directory).
1. Improve configuration file for better user experience according to the [Configuration File](#configuration) section of this guide.



<a name="configuration"></a>
## Configuration File

`/src/data/config.json` lists the databases to show. Only `title` and `url` are required.

```json
{
  "databases": [
    {
      "title": "DVD Rentals",
      "url": "http://localhost:3001",
      "publicDbAcessType": "read",
      "foreignKeySearch": true,
      "primaryKeyFunction": true,
      "tableRules": {
        "film": {
          "rename": "Films",
          "columnRules": {
            "rating": {
              "input": "select",
              "values": ["G", "PG", "PG-13", "R", "NC-17"],
              "operators": ["=", "!=", "in"]
            }
          }
        }
      }
    }
  ]
}
```

**For each database**

| Setting | Meaning |
| --- | --- |
| `publicDbAcessType` | `"private"` prompts visitors to log in, and holds back the query in a shared link until they do. `"read"` (the default) prompts, but runs it. `"write"` does not prompt. None of these protects the data: the database's own roles do. The spelling is as shown. |
| `foreignKeySearch` | `true` if the `foreign_keys` function is installed. |
| `primaryKeyFunction` | `true` if the `primary_keys` function is installed. Needed for editing. |
| `regexSupport` | `true` to offer regular expressions as a text filter. |
| `tableRules` | Settings for each table, by table name. |
| `columnRulesGlobal` | Settings for a column name in every table. A table's own `columnRules` win. |

**For each table**

| Setting | Meaning |
| --- | --- |
| `rename`, `description` | The name and description to show. |
| `visible` | `false` hides the table from the list. It can still be read through PostgREST. |
| `defaultViewColumns` | The columns shown at first. |
| `defaultWidthPx` | The width of its columns. |
| `columnRules` | Settings for each column, by column name. |

**For each column**

| Setting | Meaning |
| --- | --- |
| `rename` | The name to show. |
| `visible`, `editable` | `false` hides the column, or prevents editing it here. |
| `type` | `integer`, `double`, `boolean`, `array` or `string`, if PostgREST's own answer does not suit. |
| `operators` | The filters to offer: `=`, `!=`, `<`, `>`, `<=`, `>=`, `contains`, `in`, `null`, `notNull`, `matchesRegex`, and for arrays `arrayContains`, `arrayContainedBy`, `arrayOverlaps`. |
| `input`, `values`, `defaultValue` | How a filter value is entered: `text`, `textarea`, `select`, `radio` or `checkbox`; the choices, as a list of text; and the starting value. |
| `widthPx`, `minWidthPx`, `maxWidthPx` | Column widths, as numbers. |

At the top level, `seq_column_names` lists the column names that hold biological sequences. A table with one of them can also be downloaded as FASTA.



<a name="deployment"></a>
## Deployment

The deployable artifact is a directory of static files — there is no PostGUI server. Auth is
a JWT minted by the target database's own `login()` function and every request goes browser
→ PostgREST, so there is nothing for a server of ours to do. See
[ADR 0002](docs/adr/0002-deployment.md) for the reasoning and the alternatives.

Your visitors need Chrome 117, Edge 121, Firefox 121 or Safari 17, or anything newer. Those
are the oldest browsers the component library supports. An older one is not turned away, but
nobody has tested it.

<a name="docker-image"></a>
### The supported way: the Docker image

```bash
docker build -t postgui .

docker run --rm -p 8080:8080 \
  -e POSTGUI_CONFIG="$(cat my-config.json)" \
  postgui
# -> http://127.0.0.1:8080
```

`nginx:1.30-alpine`, running as an unprivileged user on port 8080. It terminates no TLS and
proxies no PostgREST: put it behind whatever already terminates TLS for you, and let the
browser talk to PostgREST directly.

**The configuration is decided at `docker run`, not at `docker build`.** `index.html` loads
`/postgui-config.js` before the application, and the container writes that file at start
from either:

```bash
-e POSTGUI_CONFIG='{"databases":[{"title":"…","url":"https://postgrest.example.org"}]}'
# or
-v ./config.json:/config.json:ro
```

The environment variable wins if both are given. The injected object is validated against
the same schema as `src/data/config.json`, and an override that does not match is reported
on the console and ignored in favour of the configuration built into the bundle — a typo
should not take down a deployment that was working. With neither set, the bundled
configuration is used and the container says so in its log.

Nothing in this file is a secret: it is served to every browser that loads the page, exactly
as the compiled-in configuration always was.

<a name="static-host"></a>
### Any other static host

`pnpm build` writes `dist/`. Anything that serves a directory will do, provided it does two
things — both are in `docker/nginx.conf` with the reasoning:

1. **SPA fallback.** Every address in `src/router.tsx` is client-side, so any path that is
   not a file must return `index.html`. In nginx that is the one line
   `try_files $uri /index.html;` that `scripts/Sample NGINX Config File.txt` has carried
   since 2019. Without it, a shared query link opened cold is a 404.
2. **Cache `/assets/*` hard and `index.html` not at all.** Vite fingerprints every asset, so
   those are safe as `public, max-age=31536000, immutable`; `index.html` and
   `postgui-config.js` must be `no-store`, or the next deploy is invisible until the last
   browser gives up.

### The three things most likely to break a first deployment

None of them is something the image can fix, so they are worth checking first:

- **CORS.** The browser loads PostGUI from one origin and calls PostgREST on another. That
  is PostgREST's `server-cors-allowed-origins`, not PostGUI's.
- **Mixed content.** A page served over HTTPS cannot call a `http://` PostgREST. Both ends
  need TLS.
- **The `url` in the configuration is what the *browser* must be able to reach**, not what
  the container can reach. `http://localhost:3001` in a container's configuration means
  localhost on the user's machine.

<a name="checklist"></a>
## Security and Deployment Checklist

Before deploying the framework on a web server, consider the following items to improve security.

1. Harden PostgREST for improved performance and security.
   1. Go through the [PostgREST docs](https://docs.postgrest.org/en/stable/).
1. Enable HTTPS for PostGUI
   1. Install SSL/TLS certificate on the web server. This should automatically enable HTTPS for the web application.
   1. Force the web server to handle the PostgREST traffic as HTTPS by setting up a reverse proxy on the port used by PostgREST.
      1. A sample NGINX configuration file is provided in this repository at `/scripts/Sample NGINX Config File.txt`. It is the 2019 original and is kept for reference; `docker/nginx.conf` is the one the image runs, and its header says which four parts of the sample it deliberately drops.
1. Authentication System
   1. Be sure to enable HTTPS first.
   1. Execute the scripts in the `/scripts/` directory to create an authentication system schema in the database.
   1. Check that `db-anon-role` in PostgREST's `db.conf` is `anon`, and [not your own database user](#anon-role).
   1. Insert new emails and passwords for more users.
   1. Fine tune authentication control to suit your data.



<a name="contact"></a>
## Contact

_Priyank K. Purohit, Dr. David Guttman, Dr. Nicholas Provart_

_University of Toronto_
