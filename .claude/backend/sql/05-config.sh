#!/bin/bash
# Store the JWT secret as a database-level setting so login() reads it via
# current_setting() instead of hardcoding it (the shipped scripts/Authentication.sql
# embeds the secret in the function body, and that secret is public in git history).
set -euo pipefail
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<EOSQL
  ALTER DATABASE "$POSTGRES_DB" SET "app.jwt_secret" = '$JWT_SECRET';
EOSQL
