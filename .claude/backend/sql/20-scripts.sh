#!/bin/bash
# Sets this database up the way a user sets up theirs: with scripts/ itself, in the README's
# order, after the data is there. The only changes made are the ones the README asks for.
#
# Until December 2026 this directory held an edited copy of scripts/. The copy had a grant the
# shipped script had forgotten, so logging in worked here and not for anybody else.
set -euo pipefail

# fill FILE [PLACEHOLDER VALUE]...: the script, with its placeholders replaced. One that is not
# there any more is an error, because the script has changed and this file has to follow.
fill() {
  local file=$1 text
  text=$(<"/scripts/$file")
  shift
  while (($# > 0)); do
    if [[ $text != *"$1"* ]]; then
      echo "ERROR: scripts/$file has no \"$1\" to replace." >&2
      return 1
    fi
    text=${text//"$1"/"$2"}
    shift 2
  done
  printf '%s\n' "$text"
}

run() {
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB"
}

fill "CREATE FUNCTION.sql" | run
fill "CREATE ROLE.sql" "<<<<DATABASE_NAME>>>>" "$POSTGRES_DB" | run
fill "CREATE TABLE change_log.sql" | run
# The postgres image has no pgjwt, so this uses the replacement that Authentication.sql names.
fill "Authentication.sql" \
  "fkajs;dlkfjieondskj82naj8jkldjkldas87" "$JWT_SECRET" \
  "CHANGE_THIS_PASSWORD" "$AUTHENTICATOR_PASSWORD" \
  "CREATE EXTENSION IF NOT EXISTS pgjwt;" "$(fill pgjwt_alternative_for_aws_rds.sql)" | run
