# PostGUI's deployable artifact: a directory of static files behind nginx.
#
# ADR 0001 decision 1 settled the shape of this eight batches ago -- no Next.js, no SSR, no
# server of PostGUI's own, because there is nothing for one to do: auth is a JWT minted by
# the target database's own `login()` and every request goes browser -> PostgREST. ADR 0002
# settles what actually ships it. The short version: nginx, because
# `scripts/Sample NGINX Config File.txt` has carried `try_files $uri /index.html` since
# 2019, so the SPA fallback this application needs was already written down and tested by
# whoever deployed it last.
#
#   docker build -t postgui .
#   docker run --rm -p 8080:8080 -e POSTGUI_CONFIG="$(cat my-config.json)" postgui
#
# The image runs as a non-root user on port 8080. Nothing in it needs root, and an
# unprivileged port means the container needs no added capabilities.

# -----------------------------------------------------------------------------------------
# Build
# -----------------------------------------------------------------------------------------
# Pinned to the Node version CI's e2e job uses. `alpine` because the build needs a
# toolchain and nothing from it survives into the final image.
FROM node:24-alpine AS build

WORKDIR /app

# corepack reads `packageManager` from package.json, so the pnpm version is the repository's
# rather than whatever is newest.
RUN corepack enable

# The lockfile and the manifest first, so a source-only change does not re-resolve every
# dependency. `--frozen-lockfile` is the point of committing pnpm-lock.yaml.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

COPY . .

# `pnpm build` also enforces the bundle budget -- it is a Vite plugin, see BUNDLE_BUDGET in
# vite.config.ts -- so an image whose initial load has grown past it fails to build here
# rather than shipping.
RUN pnpm build

# -----------------------------------------------------------------------------------------
# Serve
# -----------------------------------------------------------------------------------------
FROM nginx:1.30-alpine AS serve

# nginx:alpine's own unprivileged templating is not used: the config is static and the one
# thing that varies is written by the entrypoint below.
COPY docker/nginx.conf /etc/nginx/nginx.conf
COPY docker/security-headers.conf /etc/nginx/security-headers.conf
COPY docker/entrypoint.sh /docker-entrypoint.d/40-postgui-config.sh
COPY --from=build /app/dist /usr/share/nginx/html

# The image's own default: no override, so the configuration compiled into the bundle wins.
# The entrypoint replaces this file when POSTGUI_CONFIG or /config.json is present.
RUN chmod +x /docker-entrypoint.d/40-postgui-config.sh \
 && chown -R nginx:nginx /usr/share/nginx/html /var/cache/nginx /var/log/nginx \
 && touch /var/run/nginx.pid \
 && chown nginx:nginx /var/run/nginx.pid

USER nginx
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/ || exit 1

CMD ["nginx", "-g", "daemon off;"]
