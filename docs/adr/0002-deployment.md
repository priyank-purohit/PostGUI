# 2. Deployment target: a static bundle in an nginx container

- **Status:** Accepted
- **Date:** 2026-09-14
- **Deciders:** repo owner
- **Context:** batch 11, the last batch of the modernization programme
- **Builds on:** ADR 0001, decision 1 ("stay a client-side SPA; no Next.js, no SSR")

## Context

ADR 0001 settled the *shape* of the deployable artifact in the first batch and never said
how it ships. Ten batches later there is a `dist/` directory and nothing that puts it
anywhere.

Three facts about this application constrain the answer, and all three are consequences of
decisions already taken rather than new ones.

**There is no server to run.** Auth is a JWT minted by the target database's own `login()`
function, and every request goes browser → PostgREST. A deployment that introduces a
process of PostGUI's own introduces something to secure, patch and page someone about, in
exchange for nothing.

**The addresses are client-side.** Batch 9 put the application's state in the URL —
`/db/0/table/actor`, `/db/0/table/film?query=…`, a redirect for the 2019 `/queryBuilder/…`
spelling, and a splat for everything else. None of those paths is a file. A shared link
opened cold is a request for a path the server has never heard of, so the server must
answer it with `index.html` and let the router decide. That is the SPA fallback, and
`scripts/Sample NGINX Config File.txt` has carried `try_files $uri /index.html` since 2019
— whoever deployed this last had already solved it.

**The configuration is compiled in.** `src/data/models/configModel.ts` imports
`src/data/config.json` at build time. That is right for the type safety it buys (batch 2
made it a validated boundary rather than an `any`), and it is wrong for an artifact: the
premise of the tool is that it points at *someone else's* PostgREST, and an operator who
has to install Node and run a build to change a URL does not have a deployment.

## Decision

### 1. The artifact is a Docker image: `dist/` served by nginx.

`Dockerfile` is two stages — `node:24-alpine` runs `pnpm build`, `nginx:1.27-alpine` serves
the result. Nothing from the build survives into the image that ships.

Alternatives considered and why not:

| | |
|---|---|
| **A tarball of `dist/` plus the nginx sample** | What the project effectively had. It works and it is unreproducible: the server configuration is a text file with `// TODO` in four places and no way to tell whether a deployment is running it. |
| **GitHub Pages / Netlify / Vercel** | Free and fine for a demo, and wrong for the audience. This tool is pointed at a database, which in the biology labs it was written for is usually inside an institutional network. A build artifact that can be run next to the database is the thing that gets used; a hosted page that cannot reach the database is not. Nothing here *stops* someone hosting the `dist/` directory statically — see §4. |
| **A Node server (express/serve)** | A runtime, a dependency tree and a CVE feed, to do what nginx does in a config file. |
| **Caddy** | Genuinely simpler for automatic TLS. Rejected because the SPA fallback and the cache policy already existed as nginx, in this repository, written by the person who ran the deployment — and because TLS belongs in front of this container (§3). |

### 2. `config.json` is overridable at runtime, without rebuilding.

`index.html` loads `/postgui-config.js` as a **classic** script before the application's
module script. Classic scripts run in order and module scripts are deferred, so
`window.__POSTGUI_CONFIG__` is set before `configModel.ts` evaluates, and no code has to
become asynchronous to read it.

- `public/postgui-config.js` in the repository sets nothing, so `pnpm build` and every test
  behave exactly as they did before.
- `docker/entrypoint.sh` rewrites that file at container start from `POSTGUI_CONFIG` (the
  whole JSON, as an environment variable) or from a `config.json` mounted at `/config.json`.
- `resolveConfig` in `configModel.ts` validates the injected object against the *same* Zod
  schema as the bundled one and **falls back to the bundle** when it does not match, saying
  so on the console. An operator's typo at three in the morning must not take down a
  deployment that was working a minute earlier. `src/data/models/configModel.test.ts` pins
  the precedence and both fallbacks.

This is not a secret store and is not pretending to be one: the file is served to every
browser that loads the page, exactly as the compiled-in configuration always was.
`config.json` holds URLs and display rules, and PostGUI has never had a credential to put
in it — the JWT comes from the user's own login.

### 3. The container terminates no TLS and proxies no PostgREST.

The 2019 sample did both. Neither belongs in the image:

- **TLS** in the container means certificates in the container and a restart when they
  rotate. Everything that runs a container in 2026 — an ingress controller, a load
  balancer, a reverse proxy — terminates TLS in front of it. HSTS is not set for the same
  reason: setting it on a plaintext origin behind a proxy is how a deployment locks itself
  out of its own apex domain.
- **Proxying PostgREST** would mean the front end could only ever be deployed next to its
  back end, which is the opposite of what `config.json` is for. Cross-origin access is
  PostgREST's own `server-cors-allowed-origins`.

The image listens on **8080** and runs as the unprivileged `nginx` user, so it needs no
added capability to bind its port.

### 4. Any static host still works, and that is deliberate.

The image is the supported artifact, not the only one. `dist/` is a directory of static
files; anything that can serve it with two properties will do, and both are written down in
`docker/nginx.conf` for whoever has to reproduce them elsewhere:

- **an SPA fallback** — any path that is not a file returns `index.html`;
- **no caching of `index.html` or `postgui-config.js`**, and long, immutable caching of
  `/assets/*`, which Vite fingerprints.

## Consequences

**Good**

- One command from a clean checkout to something serving:
  `docker build -t postgui . && docker run -p 8080:8080 postgui`.
- The same artifact serves any PostgREST, decided at `docker run` rather than at
  `pnpm build`.
- The bundle budget runs inside the image build (it is a Vite plugin), so an image whose
  initial load has grown past budget fails to build rather than shipping.
- The cache policy is correct for the first time: the 2019 sample's `expires 3h` for
  everything meant a deploy took up to three hours to reach a browser *and* that
  fingerprinted assets were re-fetched for no reason.

**Bad / accepted costs**

- Two ways to configure one thing. `src/data/config.json` is still the source of truth for
  development and for anyone building their own bundle; `postgui-config.js` is the source
  of truth for a running container. The precedence is written down, tested, and logged at
  container start.
- The injected configuration is a `<script>` that assigns a global. A classic script that
  does not parse fails silently apart from a console `SyntaxError` — the entrypoint's shape
  check catches the obvious cases (`POSTGUI_CONFIG=hello`) and not a missing brace.
  `nginx:alpine` has no node, python or jq to parse JSON with, and adding one to validate
  what the application validates anyway is a poor trade.
- No image is published anywhere. Nothing in this programme is pushed; building it is one
  command and publishing it is the owner's decision, as ADR 0001's ground rules require.
- **TLS, CORS and the database's own availability are outside this decision.** They are the
  three things most likely to break a first deployment, and none of them is something this
  image can fix. The README says so.
