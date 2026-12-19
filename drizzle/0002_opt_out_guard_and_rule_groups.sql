ALTER TABLE "policy_rules" ADD COLUMN "rule_group" text;--> statement-breakpoint
-- opt_outs: append-only. Revoking an opt-out is out of scope for the MVP.
CREATE TRIGGER opt_outs_append_only
  BEFORE UPDATE OR DELETE OR TRUNCATE ON opt_outs
  FOR EACH STATEMENT EXECUTE FUNCTION reject_statement();
--> statement-breakpoint
-- Same as in 0001, plus one check: rule keys must be unique at activation.
-- This is not a unique constraint because an already-activated, immutable set
-- (Agency A v1) uses one key twice.
CREATE OR REPLACE FUNCTION policy_sets_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' THEN
      RAISE EXCEPTION 'policy set must be created as a draft'
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN
      RAISE EXCEPTION 'policy set is % and cannot be deleted', OLD.status
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.status = 'draft' AND NEW.status = 'draft' THEN
    RETURN NEW;
  END IF;

  IF NOT ((OLD.status = 'draft' AND NEW.status = 'active')
       OR (OLD.status = 'active' AND NEW.status = 'retired')) THEN
    RAISE EXCEPTION 'invalid policy set transition: % to %', OLD.status, NEW.status
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  -- A transition changes the status only. The server sets the timestamps.
  IF (NEW.id, NEW.org_id, NEW.layer, NEW.version)
     IS DISTINCT FROM (OLD.id, OLD.org_id, OLD.layer, OLD.version) THEN
    RAISE EXCEPTION 'policy set columns cannot change during a transition'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.status = 'active' THEN
    IF EXISTS (
      SELECT 1 FROM policy_rules WHERE policy_set_id = NEW.id
      GROUP BY rule_key HAVING count(*) > 1
    ) THEN
      RAISE EXCEPTION 'rule keys must be unique within a policy set'
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    NEW.activated_at := clock_timestamp();
    NEW.retired_at := NULL;
  ELSE
    NEW.activated_at := OLD.activated_at;
    NEW.retired_at := clock_timestamp();
  END IF;
  RETURN NEW;
END;
$$;
