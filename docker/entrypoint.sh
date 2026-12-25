#!/bin/sh
# Writes the deployment's configuration into the served files, at container start.
#
# `nginx:alpine` runs every executable in /docker-entrypoint.d in filename order before
# starting nginx, which is why this lands there as `40-postgui-config.sh`.
#
# ## Why this exists
#
# `src/data/config.json` is a build-time import (`src/data/models/configModel.ts`), so the
# databases a bundle knows about are decided when it is built. That is fine for a project
# that deploys one instance from its own source and wrong for an image: PostGUI's premise is
# that it points at *someone else's* PostgREST, and making an operator run a Node toolchain
# to change a URL is not a deployment story. `index.html` therefore loads
# `/postgui-config.js` -- a classic script, so it runs before the deferred module -- and
# `configModel.ts` prefers `window.__POSTGUI_CONFIG__` when it is set and valid.
#
# ## Two ways in, one of them for secrets nobody should put here
#
#   POSTGUI_CONFIG='{"databases":[...]}'          environment variable, whole JSON
#   -v ./config.json:/config.json:ro              a mounted file
#
# The environment variable wins. Neither is a secret: this file is served to every browser
# that loads the page, exactly as the bundled configuration always was. `config.json` holds
# URLs and display rules, and PostGUI has never had a credential to put in it -- the JWT
# comes from the user's own login.
#
# ## Validation, and what this can and cannot check
#
# The real validation is `configModel.ts`, which parses the injected object against the same
# Zod schema as the bundled one, falls back to the bundle when it does not match, and says
# so on the console. A shell script that tried to check the same shape would be a second,
# worse, opinion about it.
#
# What this checks is that the value looks like a JSON object at all, because
# `POSTGUI_CONFIG=hello` would otherwise produce `window.__POSTGUI_CONFIG__ = hello;` and a
# ReferenceError on every page load. It is a shape check and not a parse: `nginx:alpine`
# has no node, no python and no jq, and adding one to the image to validate a file the
# application validates anyway would be a poor trade. A *syntactically* broken object still
# gets through here and fails safely -- a classic script that does not parse throws a
# SyntaxError, the global is never assigned, and `configModel.ts` uses the bundled
# configuration.

set -eu

target=/usr/share/nginx/html/postgui-config.js
source_description=""
config=""

if [ -n "${POSTGUI_CONFIG:-}" ]; then
  config=$POSTGUI_CONFIG
  source_description="the POSTGUI_CONFIG environment variable"
elif [ -f /config.json ]; then
  config=$(cat /config.json)
  source_description="/config.json"
fi

if [ -z "$config" ]; then
  echo "postgui: no POSTGUI_CONFIG and no /config.json; using the configuration built into the bundle."
  exit 0
fi

case $config in
  \{*\})
    : ;;
  *)
    echo "postgui: the configuration in $source_description does not look like a JSON object. Refusing to start." >&2
    exit 1
    ;;
esac

{
  echo "/* Written at container start from $source_description. See docker/entrypoint.sh. */"
  printf 'window.__POSTGUI_CONFIG__ = '
  printf '%s' "$config"
  echo ';'
} > "$target"

echo "postgui: configuration written to $target from $source_description."
