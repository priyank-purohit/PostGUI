#!/bin/bash
# Roles, adapted from 'scripts/CREATE ROLE.sql'. Two fixes vs the shipped script:
#   1. it used a '#' comment, which is not valid SQL and aborts the script
#   2. it hardcoded a <<<<DATABASE_NAME>>>> placeholder
# Roles must exist before 50-auth.sql inserts users: basic_auth.check_role_exists()
# is a constraint trigger that rejects any user whose role has no matching pg_role.
set -euo pipefail
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<EOSQL
  CREATE ROLE anon NOLOGIN;
  CREATE ROLE readuser NOLOGIN;
  CREATE ROLE edituser NOLOGIN;
  CREATE ROLE authenticator NOINHERIT LOGIN PASSWORD '$AUTHENTICATOR_PASSWORD';

  GRANT anon, readuser, edituser TO authenticator;

  GRANT CONNECT ON DATABASE "$POSTGRES_DB" TO readuser, edituser;
  GRANT USAGE ON SCHEMA public TO anon, readuser, edituser;
EOSQL
