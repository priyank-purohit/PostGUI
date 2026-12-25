-- Table + function grants. Runs last so pagila's tables and the rpc functions exist.
GRANT SELECT ON ALL TABLES IN SCHEMA public TO readuser;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO edituser;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO edituser;

-- The edit feature needs primary_keys(); the FK chips in the left pane need foreign_keys().
GRANT EXECUTE ON FUNCTION primary_keys() TO anon, readuser, edituser;
GRANT EXECUTE ON FUNCTION foreign_keys() TO anon, readuser, edituser;

-- Anonymous (logged-out) browsing is read-only. config.json sets publicDbAcessType=read.
GRANT SELECT ON ALL TABLES IN SCHEMA public TO anon;
