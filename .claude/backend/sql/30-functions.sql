-- Vendored from 'scripts/CREATE FUNCTION.sql' — /rpc/foreign_keys and
-- /rpc/primary_keys, consumed by DbSchema.js:453 and DbSchema.js:490.
-- Keep this a verbatim copy: it is what proves the shipped script works.

-- These functions are used by the web app to show FK chips in the left pane, and enable/disable edit feature based on presence of PK
-- Priyank Purohit, 2018

-- Reference: https://stackoverflow.com/questions/1152260/postgres-sql-to-list-table-foreign-keys/5490066#5490066
CREATE OR REPLACE FUNCTION foreign_keys () RETURNS json IMMUTABLE LANGUAGE SQL AS $$
  SELECT COALESCE(Array_to_json(Array_agg(Row_to_json(row))), '[]')
  FROM   (
    SELECT o.conname AS CONSTRAINT_NAME,
       m.relname AS TABLE_NAME,
  (SELECT a.attname
   FROM pg_attribute a
   WHERE a.attrelid = m.oid
     AND a.attnum = o.conkey[1]
     AND a.attisdropped = FALSE) AS COLUMN_NAME,
       f.relname AS foreign_table,
  (SELECT a.attname
   FROM pg_attribute a
   WHERE a.attrelid = f.oid
     AND a.attnum = o.confkey[1]
     AND a.attisdropped = FALSE) AS foreign_column
FROM pg_constraint o
LEFT JOIN pg_class c ON c.oid = o.conrelid
LEFT JOIN pg_class f ON f.oid = o.confrelid
LEFT JOIN pg_class m ON m.oid = o.conrelid
WHERE o.contype = 'f'
  AND o.conrelid IN
    (SELECT oid
     FROM pg_class c
     WHERE c.relkind = 'r')
    ) row;
  $$ ;


-- primary_keys() tells the web app which tables can be edited (a row needs a primary key
-- before PostGUI can build an UPDATE/DELETE for it).
--
-- It MUST read pg_catalog, not information_schema. information_schema.table_constraints is
-- permission-filtered: Postgres only shows a row there if the current user owns the table or
-- holds some privilege on it OTHER THAN SELECT. PostgREST executes this function as the
-- anon/readuser role, which holds only SELECT -- so the information_schema version returned
-- [] for every real deployment, the app concluded no table had a primary key, and row
-- editing was silently disabled. (Worse, when it *did* return rows -- to a superuser -- it
-- grouped by table_name across every schema, so pg_catalog tables leaked into the result.)
-- pg_catalog is not permission-filtered, so this version answers the same for every role.
--
-- Response shape is unchanged: [{"table": "...", "primary_keys": ["col", ...]}, ...]
-- consumed by src/components/DataTable.js and src/components/EditCard.js.
--
-- STABLE, not IMMUTABLE: the answer changes when the schema changes.
CREATE OR REPLACE FUNCTION primary_keys() RETURNS json STABLE LANGUAGE SQL AS $$
  SELECT COALESCE(json_agg(row_to_json(r) ORDER BY r."table"), '[]'::json)
  FROM (
    SELECT c.relname::text AS "table",
           array_agg(a.attname::text ORDER BY k.ord) AS primary_keys
      FROM pg_constraint con
      JOIN pg_class      c ON c.oid = con.conrelid
      JOIN pg_namespace  n ON n.oid = c.relnamespace
      CROSS JOIN LATERAL unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord)
      JOIN pg_attribute  a ON a.attrelid = c.oid AND a.attnum = k.attnum
     WHERE con.contype = 'p'
       AND n.nspname   = 'public'
       AND c.relkind   IN ('r', 'p')
     GROUP BY c.relname
  ) r;
$$;

-- Historical note: this file used to carry a commented-out "role independent way" to read
-- primary keys, added because the information_schema version above was already known to be
-- role-dependent. It was never wired up, and it could not be: it relied on pg_class.relhaspkey
-- and pg_attrdef.adsrc, both removed in PostgreSQL 12. The definition above is that idea
-- rewritten against a modern pg_catalog, so the dead block has been deleted.
