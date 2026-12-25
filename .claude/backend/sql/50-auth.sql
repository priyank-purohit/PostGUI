-- Adapted from scripts/Authentication.sql. Three deliberate deviations:
--   1. the JWT secret comes from current_setting('app.jwt_secret') instead of being
--      hardcoded in the function body (the shipped secret is public in git history)
--   2. jwt_token gains a "tokenExpiry" field, which the shipped login() does not return.
--      PostGUI accepts both, so a login that works here says nothing about the shipped
--      answer: that is what Auth.test.ts and e2e/login.spec.ts are for.
--   3. CREATE ROLE moved to 40-roles.sh so the check_role_exists trigger can pass.

CREATE SCHEMA IF NOT EXISTS basic_auth;

CREATE TABLE IF NOT EXISTS basic_auth.users (
  email TEXT PRIMARY KEY CHECK ( email ~* '^.+@.+\..+$' ),
  pass  TEXT NOT NULL CHECK (length(pass) < 512),
  role  NAME NOT NULL CHECK (length(role) < 512)
);

CREATE OR REPLACE FUNCTION basic_auth.check_role_exists() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles AS r WHERE r.rolname = new.role) THEN
    RAISE foreign_key_violation USING message = 'unknown database role: ' || new.role;
    RETURN null;
  END IF;
  RETURN new;
END
$$;

DROP TRIGGER IF EXISTS ensure_user_role_exists ON basic_auth.users;
CREATE CONSTRAINT TRIGGER ensure_user_role_exists
  AFTER INSERT OR UPDATE ON basic_auth.users
  FOR EACH ROW EXECUTE PROCEDURE basic_auth.check_role_exists();

CREATE OR REPLACE FUNCTION basic_auth.encrypt_pass() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF tg_op = 'INSERT' OR new.pass <> old.pass THEN
    new.pass = crypt(new.pass, gen_salt('bf'));
  END IF;
  RETURN new;
END
$$;

DROP TRIGGER IF EXISTS encrypt_pass ON basic_auth.users;
CREATE TRIGGER encrypt_pass
  BEFORE INSERT OR UPDATE ON basic_auth.users
  FOR EACH ROW EXECUTE PROCEDURE basic_auth.encrypt_pass();

CREATE OR REPLACE FUNCTION basic_auth.user_role(email TEXT, pass TEXT) RETURNS name
LANGUAGE plpgsql AS $$
BEGIN
  RETURN (
    SELECT role FROM basic_auth.users
     WHERE users.email = user_role.email
       AND users.pass  = crypt(user_role.pass, users.pass)
  );
END;
$$;

DROP TYPE IF EXISTS basic_auth.jwt_token CASCADE;
CREATE TYPE basic_auth.jwt_token AS (
  token         text,
  "tokenExpiry" bigint   -- epoch MILLIseconds: Auth.js compares against Date.now()
);

CREATE OR REPLACE FUNCTION login(email TEXT, pass TEXT) RETURNS basic_auth.jwt_token
LANGUAGE plpgsql AS $$
DECLARE
  _role   name;
  _exp    integer;
  result  basic_auth.jwt_token;
BEGIN
  SELECT basic_auth.user_role(email, pass) INTO _role;
  IF _role IS NULL THEN
    RAISE invalid_password USING message = 'invalid user or password';
  END IF;

  _exp := extract(epoch FROM now())::integer + 60*60;

  SELECT sign(row_to_json(r), current_setting('app.jwt_secret')) AS token,
         _exp::bigint * 1000 AS "tokenExpiry"
    FROM (
      SELECT _role AS role, login.email AS email, _exp AS exp
    ) r
    INTO result;

  RETURN result;
END;
$$;

-- Local dev credentials. Safe to publish: this stack binds to 127.0.0.1 only.
INSERT INTO basic_auth.users (email, pass, role) VALUES
  ('admin@postgui.local', 'postgui', 'edituser'),
  ('read@postgui.local',  'postgui', 'readuser')
ON CONFLICT (email) DO NOTHING;

GRANT USAGE ON SCHEMA basic_auth TO anon, readuser, edituser;
GRANT SELECT ON TABLE basic_auth.users TO anon;
GRANT EXECUTE ON FUNCTION login(text, text) TO anon, readuser, edituser;
