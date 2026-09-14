-- If any tables are added after executing these statements, then re-execute the GRANT USAGE and
-- GRANT SELECT ON statements so the readonly user can access the newly created tables.
-- These were adapted from the PostgREST docs, additional details can be found in the original
-- doc: http://postgrest.org/en/v5.0/auth.html#client-auth
-- Priyank Purohit, 2018

-- ==========================================================================================
-- THIS SCRIPT WILL NOT RUN AS-IS. Every <<<<DATABASE_NAME>>>> below is a placeholder and must
-- be replaced with your actual database name before you execute it; psql has no variable that
-- fills it in for you. There are three occurrences in live statements plus one in a commented
-- out block. The quickest way:
--
--     sed 's/<<<<DATABASE_NAME>>>>/my_database/g' 'CREATE ROLE.sql' | psql -v ON_ERROR_STOP=1 -d my_database
--
-- Run 'CREATE FUNCTION.sql' FIRST: the GRANT EXECUTE statements at the bottom of this file
-- reference primary_keys() and foreign_keys(), which that script creates.
-- ==========================================================================================

-- Allows for read only access
CREATE ROLE readuser;
GRANT CONNECT ON DATABASE <<<<DATABASE_NAME>>>> TO readuser;
GRANT USAGE ON SCHEMA public TO readuser;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO readuser;

-- -- Disable read only access
-- REVOKE CONNECT ON DATABASE <<<<DATABASE_NAME>>>> FROM readuser;
-- REVOKE USAGE ON SCHEMA public FROM readuser;
-- REVOKE SELECT ON ALL TABLES IN SCHEMA public FROM readuser;

-- Can do everything PostgREST can ('#' is not a SQL comment marker; using it here aborted
-- the whole script, so nothing below this line was ever created)
CREATE ROLE edituser;
GRANT CONNECT ON DATABASE <<<<DATABASE_NAME>>>> TO edituser;
GRANT USAGE ON SCHEMA public TO edituser;
GRANT SELECT ON ALL TABLES IN SCHEMA public to edituser;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public to edituser;
GRANT EXECUTE ON FUNCTION primary_keys() to edituser; 
GRANT EXECUTE ON FUNCTION foreign_keys() to edituser; 