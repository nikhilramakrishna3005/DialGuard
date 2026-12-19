-- Guards that Drizzle cannot express: the policy lifecycle, policy rule
-- immutability, and append-only tables.

-- policy_sets: draft -> active -> retired, and nothing else once activated.
CREATE FUNCTION policy_sets_guard() RETURNS trigger LANGUAGE plpgsql AS $$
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
    NEW.activated_at := clock_timestamp();
    NEW.retired_at := NULL;
  ELSE
    NEW.activated_at := OLD.activated_at;
    NEW.retired_at := clock_timestamp();
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER policy_sets_guard
  BEFORE INSERT OR UPDATE OR DELETE ON policy_sets
  FOR EACH ROW EXECUTE FUNCTION policy_sets_guard();
--> statement-breakpoint
-- policy_rules: editable only while the parent set is a draft.
CREATE FUNCTION policy_rules_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  set_id uuid := CASE WHEN TG_OP = 'INSERT' THEN NEW.policy_set_id ELSE OLD.policy_set_id END;
  set_status policy_status;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.policy_set_id <> OLD.policy_set_id THEN
    RAISE EXCEPTION 'policy rule cannot move to another policy set'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  -- FOR SHARE conflicts with the row lock an activation takes. A rule edit and
  -- an activation therefore run one after the other, and an edit that waited
  -- sees the new status. The foreign key's own lock is too weak for this.
  SELECT status INTO set_status FROM policy_sets WHERE id = set_id FOR SHARE;
  IF set_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'policy rules can only change while the set is a draft (status: %)',
      coalesce(set_status::text, 'not found')
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER policy_rules_guard
  BEFORE INSERT OR UPDATE OR DELETE ON policy_rules
  FOR EACH ROW EXECUTE FUNCTION policy_rules_guard();
--> statement-breakpoint
CREATE FUNCTION reject_statement() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is not allowed on %', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'integrity_constraint_violation';
END;
$$;
--> statement-breakpoint
-- decisions and audit_events: append-only.
CREATE TRIGGER decisions_append_only
  BEFORE UPDATE OR DELETE OR TRUNCATE ON decisions
  FOR EACH STATEMENT EXECUTE FUNCTION reject_statement();
--> statement-breakpoint
CREATE TRIGGER audit_events_append_only
  BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION reject_statement();
--> statement-breakpoint
-- TRUNCATE skips row triggers, so it needs its own guard on policy tables.
CREATE TRIGGER policy_sets_no_truncate
  BEFORE TRUNCATE ON policy_sets
  FOR EACH STATEMENT EXECUTE FUNCTION reject_statement();
--> statement-breakpoint
CREATE TRIGGER policy_rules_no_truncate
  BEFORE TRUNCATE ON policy_rules
  FOR EACH STATEMENT EXECUTE FUNCTION reject_statement();
