CREATE TABLE IF NOT EXISTS pilot_state (
  id integer PRIMARY KEY CHECK (id = 1),
  data jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS pilot_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  actor text NOT NULL,
  action text NOT NULL,
  record text NOT NULL,
  reason text NOT NULL,
  changes jsonb NOT NULL
);
CREATE OR REPLACE FUNCTION reject_pilot_audit_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Pilot audit records are append-only';
END;
$$;
CREATE OR REPLACE TRIGGER pilot_audit_append_only
BEFORE UPDATE OR DELETE OR TRUNCATE ON pilot_audit
FOR EACH STATEMENT EXECUTE FUNCTION reject_pilot_audit_mutation();
