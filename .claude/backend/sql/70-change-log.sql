-- The audit table the application writes to after every successful row change.
--
-- Vendored verbatim from `scripts/CREATE TABLE change_log.sql`, the same treatment
-- `30-functions.sql` gives `scripts/CREATE FUNCTION.sql`: this file is the shipped script,
-- so a cold `reset` is also a test that the shipped script still applies cleanly.
--
-- It runs at 70, *after* 60-grants.sql, deliberately. 60-grants hands edituser
-- SELECT/INSERT/UPDATE/DELETE on every table in the schema; the shipped script narrows
-- change_log to SELECT + INSERT, which is the whole point of an audit table. Running it
-- first would let the blanket grant re-widen it.
--
-- Batches 4a-10 left this table out because creating it moves `primary_keys()` from 70 to
-- 71. Batch 11 added it: `DataTable.postReqToChangeLog` POSTs here from inside the PATCH's
-- `.then()`, so without the table every successful write was followed by the snackbar
-- "Error committing CHANGE LOG!" -- a tool reporting failure on every successful save.

-- >>> begin scripts/CREATE TABLE change_log.sql

-- Creates a table to keep track of changes
DROP TABLE IF EXISTS change_log;
CREATE TABLE change_log (
p_id SERIAL PRIMARY KEY,
change_timestamp timestamp NOT NULL,
table_changed TEXT NOT NULL,
primary_key_of_changed_row TEXT NOT NULL,
column_changed TEXT NOT NULL,
old_value TEXT NOT NULL,
new_value TEXT NOT NULL,
notes TEXT,
user_name TEXT NOT NULL
);


-- Allow the edit user to do only insertions to the change_log
-- It is also possible to make this change_log invisible to edit users by revoking SELECT on change_log to edituser.
REVOKE ALL ON TABLE change_log FROM edituser;
GRANT SELECT, INSERT ON TABLE change_log TO edituser;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO edituser;

-- <<< end scripts/CREATE TABLE change_log.sql
