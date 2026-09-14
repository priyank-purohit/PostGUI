#!/usr/bin/env bash
# Launch chrome-devtools-mcp against a policy-free headless Chromium shell.
#
# Why not plain Chrome: this machine has a managed policy (BrowserSignin=2) that puts
# every fresh "Google Chrome.app" profile behind a sign-in wall, so a headless launch
# hangs forever with no error and no flag can override it. The Puppeteer / Playwright
# "chrome-headless-shell" builds carry no such policy, so we point Chrome DevTools MCP
# at one of those instead.
set -euo pipefail

repo_root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)

# Resolve a headless shell: explicit override, else newest Puppeteer, else Playwright.
# NB: no `| head -1` across the two lookups - under `set -o pipefail` an early-closing
# `head` sends SIGPIPE to the upstream `ls`, which aborts this script with status 141.
shell_bin="${POSTGUI_CHROME_SHELL:-}"
if [[ -z $shell_bin ]]; then
  puppeteer_shell=$(ls -1d "$HOME"/.cache/puppeteer/chrome-headless-shell/*/chrome-headless-shell-*/chrome-headless-shell 2>/dev/null | sort -V | tail -1 || true)
  playwright_shell=$(ls -1d "$HOME"/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-*/chrome-headless-shell 2>/dev/null | sort -V | tail -1 || true)
  shell_bin=${puppeteer_shell:-$playwright_shell}
fi

if [[ -z $shell_bin || ! -x $shell_bin ]]; then
  cat >&2 <<'MSG'
chrome-mcp.sh: no chrome-headless-shell found.

Install one with:
  npx @puppeteer/browsers install chrome-headless-shell@stable

Or point POSTGUI_CHROME_SHELL at an existing binary.
MSG
  exit 1
fi

# take_screenshot can only write inside a declared workspace root.
shots_dir="$repo_root/.claude/screenshots"
mkdir -p "$shots_dir"

exec npx -y chrome-devtools-mcp@1.9.0 \
  --headless \
  --isolated \
  --viewport 1440x900 \
  --executablePath "$shell_bin" \
  --workspace "$shots_dir" \
  --no-usage-statistics \
  "$@"
