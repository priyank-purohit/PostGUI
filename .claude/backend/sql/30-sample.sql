-- The two things this database has that scripts/ does not give it.

-- Its own logins, in place of the ones in Authentication.sql. Safe to publish: the stack
-- listens on 127.0.0.1 only.
TRUNCATE basic_auth.users;
INSERT INTO basic_auth.users (email, pass, role) VALUES
  ('admin@postgui.local', 'postgui', 'edituser'),
  ('read@postgui.local',  'postgui', 'readuser');

-- Reading without logging in, with the statements the README gives for it.
GRANT SELECT ON ALL TABLES IN SCHEMA public TO anon;
REVOKE ALL ON TABLE change_log FROM anon;
